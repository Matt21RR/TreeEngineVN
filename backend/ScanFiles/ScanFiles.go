package ScanFiles

import (
	"io/fs"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

var audioExtensions = map[string]bool{
	".mp3":  true,
	".wav":  true,
	".flac": true,
	".aac":  true,
	".ogg":  true,
	".m4a":  true,
	".wma":  true,
	".aiff": true,
	".ape":  true,
	".opus": true,
}

// ImageMimeTypes: extensiones de textura (en minusculas) -> MIME. Son las que
// el <img> de Chromium (WebView2 en Windows, Electron en Linux) decodifica, que
// es lo que usa el motor (ResourceLoader -> new Image -> createImageBitmap).
// Fuera: TIFF, HEIC, JPEG XL, TGA, DDS, KTX2, PSD. Los animados (GIF, APNG,
// WebP) quedan con su primer frame.
var ImageMimeTypes = map[string]string{
	".jpg":   "image/jpeg",
	".jpeg":  "image/jpeg",
	".jpe":   "image/jpeg",
	".jfif":  "image/jpeg",
	".pjpeg": "image/jpeg",
	".pjp":   "image/jpeg",
	".png":   "image/png",
	".apng":  "image/apng",
	".gif":   "image/gif",
	".webp":  "image/webp",
	".avif":  "image/avif",
	".bmp":   "image/bmp",
	".ico":   "image/x-icon",
	".cur":   "image/x-icon",
	".svg":   "image/svg+xml",
}

var scriptExtensions = map[string]bool{
	".txt": true,
}

var modelExtensions = map[string]bool{
	".glb":  true,
	".gltf": true,
}

func isFromFileType(filename string, typeFile string) bool {
	ext := strings.ToLower(filepath.Ext(filename))
	switch typeFile {
	case "sound":
		return audioExtensions[ext]
	case "texture":
		return ImageMimeTypes[ext] != ""
	case "script":
		return scriptExtensions[ext]
	case "model":
		return modelExtensions[ext]
	default:
		return false
	}
}

// withTrailingSeparator: WalkDir no entra en una raiz que sea symlink (Linux)
// o junction (Windows; desde Go 1.23 ni EvalSymlinks los resuelve), p.ej.
// ./game enlazado junto al ejecutable. Con separador final, el Lstat de la
// raiz sigue el enlace.
func withTrailingSeparator(rootPath string) string {
	if !strings.HasSuffix(rootPath, "/") && !strings.HasSuffix(rootPath, string(filepath.Separator)) {
		rootPath += string(filepath.Separator)
	}
	return rootPath
}

// scanRelPaths devuelve las rutas (relativas a rootPath, con "/") de los
// archivos de typeFile, ordenadas para que el resultado sea determinista.
func scanRelPaths(rootPath string, typeFile string) ([]string, error) {
	rootPath = withTrailingSeparator(rootPath)
	var paths []string
	err := filepath.WalkDir(rootPath, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() && isFromFileType(d.Name(), typeFile) {
			relativePath, err := filepath.Rel(rootPath, path)
			if err != nil {
				return err
			}
			paths = append(paths, filepath.ToSlash(relativePath))
		}
		return nil
	})
	sort.Strings(paths)
	return paths, err
}

// keyForRelPath: clave por defecto de un archivo. Ruta relativa sin extension,
// con las barras cambiadas por raya al piso ("chars/jhon/idle.jpg" -> "chars_jhon_idle").
func keyForRelPath(rel string) string {
	key := strings.TrimSuffix(rel, filepath.Ext(rel))
	return strings.ReplaceAll(key, "/", "_")
}

// uniqueKey devuelve base si esta libre, o base_2, base_3... (el primero libre).
func uniqueKey(base string, taken func(string) bool) string {
	if !taken(base) {
		return base
	}
	for i := 2; ; i++ {
		candidate := base + "_" + strconv.Itoa(i)
		if !taken(candidate) {
			return candidate
		}
	}
}

// assignKeys da a cada ruta (en orden) su clave por defecto sin chocar con
// taken ni entre ellas. Dos archivos pueden dar la misma clave ("a/b.png" y
// "a_b.png", o "logo.png" y "logo.jpg"): primero se reparten las claves base
// (el primero en orden gana) y luego los que chocaron reciben sufijo _2, _3...
// Asi un "logo_2.png" real conserva su clave natural. Devuelve rel -> clave.
func assignKeys(rels []string, taken func(string) bool) map[string]string {
	keys := make(map[string]string, len(rels))
	used := make(map[string]bool, len(rels))
	isTaken := func(k string) bool { return used[k] || taken(k) }
	var pending []string
	for _, rel := range rels {
		base := keyForRelPath(rel)
		if isTaken(base) {
			pending = append(pending, rel)
			continue
		}
		keys[rel] = base
		used[base] = true
	}
	//*Los sufijos no deben robarle la clave base a otro archivo del lote.
	for _, rel := range rels {
		used[keyForRelPath(rel)] = true
	}
	for _, rel := range pending {
		key := uniqueKey(keyForRelPath(rel), isTaken)
		keys[rel] = key
		used[key] = true
	}
	return keys
}

func ScanFiles(rootPath string, typeFile string) (map[string]string, error) {
	fileMap := make(map[string]string)
	paths, err := scanRelPaths(rootPath, typeFile)
	keys := assignKeys(paths, func(string) bool { return false })
	for _, rel := range paths {
		fileMap[keys[rel]] = "./" + rel
	}
	return fileMap, err
}
