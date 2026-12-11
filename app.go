package main

import (
	"fmt"

	"github.com/wailsapp/wails/v3/pkg/application"

	"TreeEngineVN/backend/Api"
	"TreeEngineVN/backend/Request"
	"TreeEngineVN/backend/ScanFiles"
)

// App es el servicio que Wails expone al frontend (main.App.<Metodo>).
type App struct {
	window *application.WebviewWindow // ventana principal, la asigna main.go
}

// NewApp creates a new App application struct
func NewApp() *App {
	return &App{}
}

func (a *App) ToggleFullscreen() {
	if a.window != nil {
		a.window.ToggleFullscreen()
	}
}

func (a *App) RequestFile(path string) (string, error) {
	fmt.Println("Leyendo: " + path)
	return Request.RequestFile(path)
}

func (a *App) RequestFileWithMime(path string) (string, error) {
	fmt.Println("Leyendo: " + path)
	return Request.RequestFileWithMime(path)
}

// GetAssetBaseURL devuelve la URL del servidor local de ./game (ver
// backend/Request/AssetServer.go). El frontend la usa para descargar
// binarios grandes (modelos .glb) por fetch directo en vez de base64.
func (a *App) GetAssetBaseURL() (string, error) {
	return Request.StartGameFileServer()
}

func (a *App) ScanFiles(rootPath string, typeFile string) (map[string]string, error) {
	fmt.Println("Scanning files in:", rootPath, "of type:", typeFile)
	return ScanFiles.ScanFiles(rootPath, typeFile)
}

// PlanAssetIndexSync compara textures/sounds/models.json de dir con los
// archivos reales, sin escribir nada (ver backend/ScanFiles/SyncIndex.go).
func (a *App) PlanAssetIndexSync(dir string, typeFile string) (ScanFiles.SyncReport, error) {
	fmt.Println("Planning index sync in:", dir, "of type:", typeFile)
	return ScanFiles.PlanIndexSync(dir, typeFile)
}

// ApplyAssetIndexSync escribe el indice revisado por el usuario.
func (a *App) ApplyAssetIndexSync(dir string, typeFile string, entries []ScanFiles.IndexEntry) error {
	fmt.Println("Writing index sync in:", dir, "of type:", typeFile)
	return ScanFiles.ApplyIndexSync(dir, typeFile, entries)
}

func (a *App) FileExists(path string) bool {
	return Api.FileExists(path)
}

func (a *App) Request(request map[string]string) any {
	fmt.Println("Action:", request["action"])
	return Request.Request(request)
}

// CopyFilesTo copia archivos/carpetas del SO (p. ej. soltados con drag & drop)
// a dir. Devuelve los nombres copiados.
func (a *App) CopyFilesTo(paths []string, dir string) ([]string, error) {
	return Api.CopyFilesTo(paths, dir)
}

func (a *App) OpenFileExplorer(path string) error {
	return Api.OpenFileExplorer(path)
}
