package main

import (
	"embed"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"TreeEngineVN/backend/ScanFiles"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed all:frontend/dist
var assets embed.FS

// Evento que recibe el frontend (backend.ts → onFilesDropped) al soltar archivos.
const filesDroppedEvent = "treeengine:files-dropped"

func main() {
	setupWorkDir()
	appService := NewApp()

	app := application.New(application.Options{
		Name: "TreeEngineVN",
		Services: []application.Service{
			application.NewService(appService),
		},
		Assets: application.AssetOptions{
			Handler:    application.AssetFileServerFS(assets),
			Middleware: fileServerMiddleware,
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		Windows: application.WindowsOptions{
			// Wails v3 borra WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS en un init() (en v2
			// si se respetaba). Para pasar argumentos a WebView2, p. ej. depurar con
			// TREEENGINE_WEBVIEW2_ARGS=--remote-debugging-port=9222, se usa esta variable.
			AdditionalBrowserArgs: strings.Fields(os.Getenv("TREEENGINE_WEBVIEW2_ARGS")),
		},
	})

	appService.window = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "TreeEngineVN",
		Width:            800,
		Height:           600,
		URL:              "/",
		BackgroundColour: application.NewRGB(27, 38, 54),
		// Sin esto el runtime de v3 bloquea todo drop de archivos del SO (pone
		// dropEffect='none'), incluso los drops HTML5. Solo se aceptan sobre
		// elementos con el atributo data-file-drop-target.
		EnableFileDrop: true,
	})

	// Wails entrega las rutas reales de los archivos soltados. Se reenvian al
	// frontend, que decide la carpeta destino y llama a App.CopyFilesTo.
	appService.window.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
		targetID := ""
		if details := e.Context().DropTargetDetails(); details != nil {
			targetID = details.ElementID
		}
		app.Event.Emit(filesDroppedEvent, map[string]any{
			"files":    e.Context().DroppedFiles(),
			"targetId": targetID,
		})
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

func fileServerMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Println("Requested URL:", r.URL.Path)
		if strings.HasPrefix(r.URL.Path, "/game/") {
			serveGameFile(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func serveGameFile(w http.ResponseWriter, r *http.Request) {
	requestedFile := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/game/"))
	fullPath := filepath.Join("./game", requestedFile)

	file, err := os.Open(fullPath)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()

	stat, err := file.Stat()
	if err != nil {
		http.Error(w, "Internal Server Error", http.StatusInternalServerError)
		return
	}

	contentType := getContentType(filepath.Ext(requestedFile))
	w.Header().Set("Content-Type", contentType)

	http.ServeContent(w, r, requestedFile, stat.ModTime(), file)
}

func getContentType(ext string) string {
	if ct := ScanFiles.ImageMimeTypes[strings.ToLower(ext)]; ct != "" {
		return ct
	}
	return "application/octet-stream"
}
