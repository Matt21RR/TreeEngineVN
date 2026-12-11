// Sidecar del backend para el shell de Electron (build de Linux).
//
// Expone por HTTP en 127.0.0.1 los mismos metodos que el App de Wails
// (app.go), sin depender de Wails ni de CGO, asi que compila para Linux desde
// cualquier SO:  GOOS=linux CGO_ENABLED=0 go build ./cmd/sidecar
//
// Rutas (bajo un token aleatorio por sesion):
//
//	POST /<token>/rpc/<Metodo>  body: array JSON de argumentos
//	                            resp: {"result": ...} o {"error": "..."}
//	GET  /<token>/game/...      archivos de ./game (solo lectura)
//
// Al estar listo imprime en stdout: TREEENGINE_READY http://127.0.0.1:<port>/<token>
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"TreeEngineVN/backend/Api"
	"TreeEngineVN/backend/Request"
	"TreeEngineVN/backend/ScanFiles"
)

func main() {
	root := flag.String("root", "", "directorio de trabajo (donde esta ./game); por defecto, la carpeta del ejecutable")
	exitOnStdinClose := flag.Bool("exit-on-stdin-close", false, "terminar cuando se cierre stdin (lo usa Electron para no dejar procesos huerfanos)")
	flag.Parse()

	if err := chdirRoot(*root); err != nil {
		fmt.Fprintln(os.Stderr, "No se pudo cambiar al directorio raiz:", err)
		os.Exit(1)
	}

	token, err := Request.RandomToken()
	if err != nil {
		fmt.Fprintln(os.Stderr, "No se pudo generar el token:", err)
		os.Exit(1)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fmt.Fprintln(os.Stderr, "No se pudo abrir el puerto:", err)
		os.Exit(1)
	}

	prefix := "/" + token
	base := fmt.Sprintf("http://%s%s", ln.Addr().String(), prefix)

	mux := http.NewServeMux()
	mux.Handle(prefix+"/game/", http.StripPrefix(prefix+"/game", Request.GameFilesHandler()))
	mux.HandleFunc(prefix+"/rpc/", func(w http.ResponseWriter, r *http.Request) {
		handleRPC(w, r, strings.TrimPrefix(r.URL.Path, prefix+"/rpc/"), base)
	})

	if *exitOnStdinClose {
		go func() {
			_, _ = io.Copy(io.Discard, os.Stdin)
			os.Exit(0)
		}()
	}

	fmt.Println("TREEENGINE_READY " + base)
	if err := http.Serve(ln, Request.CORSMiddleware(mux, true)); err != nil {
		fmt.Fprintln(os.Stderr, "Servidor terminado:", err)
		os.Exit(1)
	}
}

func chdirRoot(root string) error {
	if root == "" {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		if real, err := filepath.EvalSymlinks(exe); err == nil {
			exe = real
		}
		root = filepath.Dir(exe)
	}
	return os.Chdir(root)
}

type rpcResponse struct {
	Result any    `json:"result"`
	Error  string `json:"error,omitempty"`
}

func handleRPC(w http.ResponseWriter, r *http.Request, method string, base string) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var args []json.RawMessage
	if err := json.NewDecoder(r.Body).Decode(&args); err != nil {
		writeJSON(w, http.StatusBadRequest, rpcResponse{Error: "invalid args: " + err.Error()})
		return
	}

	result, err := dispatch(method, args, base)
	if err != nil {
		writeJSON(w, http.StatusOK, rpcResponse{Error: err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, rpcResponse{Result: result})
}

// dispatch reproduce los metodos de App (app.go). ToggleFullscreen no esta:
// lo resuelve Electron.
func dispatch(method string, args []json.RawMessage, base string) (any, error) {
	switch method {
	case "RequestFile":
		var path string
		if err := argsInto(args, &path); err != nil {
			return nil, err
		}
		fmt.Println("Leyendo: " + path)
		return Request.RequestFile(path)

	case "RequestFileWithMime":
		var path string
		if err := argsInto(args, &path); err != nil {
			return nil, err
		}
		fmt.Println("Leyendo: " + path)
		return Request.RequestFileWithMime(path)

	case "ScanFiles":
		var rootPath, typeFile string
		if err := argsInto(args, &rootPath, &typeFile); err != nil {
			return nil, err
		}
		fmt.Println("Scanning files in:", rootPath, "of type:", typeFile)
		return ScanFiles.ScanFiles(rootPath, typeFile)

	case "FileExists":
		var path string
		if err := argsInto(args, &path); err != nil {
			return nil, err
		}
		return Api.FileExists(path), nil

	case "Request":
		var request map[string]string
		if err := argsInto(args, &request); err != nil {
			return nil, err
		}
		fmt.Println("Action:", request["action"])
		return Request.Request(request), nil

	case "OpenFileExplorer":
		var path string
		if err := argsInto(args, &path); err != nil {
			return nil, err
		}
		return nil, Api.OpenFileExplorer(path)

	case "CopyFilesTo":
		var paths []string
		var dir string
		if err := argsInto(args, &paths, &dir); err != nil {
			return nil, err
		}
		return Api.CopyFilesTo(paths, dir)

	case "PlanAssetIndexSync":
		var dir, typeFile string
		if err := argsInto(args, &dir, &typeFile); err != nil {
			return nil, err
		}
		return ScanFiles.PlanIndexSync(dir, typeFile)

	case "ApplyAssetIndexSync":
		var dir, typeFile string
		var entries []ScanFiles.IndexEntry
		if err := argsInto(args, &dir, &typeFile, &entries); err != nil {
			return nil, err
		}
		return nil, ScanFiles.ApplyIndexSync(dir, typeFile, entries)

	case "GetAssetBaseURL":
		return base + "/game", nil

	default:
		return nil, fmt.Errorf("unknown method: %s", method)
	}
}

func argsInto(args []json.RawMessage, dst ...any) error {
	if len(args) != len(dst) {
		return fmt.Errorf("expected %d args, got %d", len(dst), len(args))
	}
	for i := range dst {
		if err := json.Unmarshal(args[i], dst[i]); err != nil {
			return fmt.Errorf("arg %d: %w", i, err)
		}
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
