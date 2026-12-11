package ScanFiles

// Sincronizacion de los indices de assets (textures.json, sounds.json,
// models.json) con los archivos reales del directorio. A diferencia de
// ScanFiles, conserva los alias existentes (p.ej. "background" ->
// "./residentialComplex1.png"), su orden, y reporta los cambios para que el
// usuario los revise antes de escribir (PlanIndexSync -> ApplyIndexSync).

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strings"
)

// IndexEntry es una entrada del indice. Raw guarda tal cual un valor que no
// es string (entrada invalida que se conserva sin tocar).
type IndexEntry struct {
	Key  string          `json:"key"`
	Path string          `json:"path"`
	Raw  json.RawMessage `json:"raw,omitempty"`
}

const (
	StatusKept      = "kept"      // sin cambios
	StatusAdded     = "added"     // archivo nuevo, sin alias previo
	StatusRemoved   = "removed"   // alias cuyo archivo ya no existe
	StatusPathFixed = "pathFixed" // mismo archivo, ruta reescrita ("./", "/", mayusculas)
	StatusInvalid   = "invalid"   // valor no string: se conserva tal cual
)

type SyncEntry struct {
	IndexEntry
	Status     string   `json:"status"`
	PrevPath   string   `json:"prevPath,omitempty"`   // pathFixed: ruta anterior
	WantedKey  string   `json:"wantedKey,omitempty"`  // added: clave que le tocaba si choco
	Note       string   `json:"note,omitempty"`       // explicacion para la UI
	Candidates []string `json:"candidates,omitempty"` // removed: archivos nuevos reasignables
	Suggested  string   `json:"suggested,omitempty"`  // removed: rename/move probable
}

type SyncReport struct {
	TypeFile     string      `json:"typeFile"`
	Dir          string      `json:"dir"`
	IndexPath    string      `json:"indexPath"`
	IndexExisted bool        `json:"indexExisted"`
	ScannedCount int         `json:"scannedCount"`
	Entries      []SyncEntry `json:"entries"`
	Warnings     []string    `json:"warnings"`
}

var indexFiles = map[string]string{
	"texture": "textures.json",
	"sound":   "sounds.json",
	"model":   "models.json",
}

func indexFileFor(typeFile string) (string, error) {
	name, ok := indexFiles[typeFile]
	if !ok {
		return "", fmt.Errorf("tipo de asset sin indice: %q", typeFile)
	}
	return name, nil
}

// foldCaseFS: en Windows y macOS el sistema de archivos no distingue
// mayusculas, asi que "./Marker.png" y "./marker.png" son el mismo archivo.
var foldCaseFS = runtime.GOOS == "windows" || runtime.GOOS == "darwin"

func cleanRel(p string) string {
	return path.Clean(strings.ReplaceAll(p, "\\", "/"))
}

func normRel(p string, foldCase bool) string {
	n := cleanRel(p)
	if foldCase {
		n = strings.ToLower(n)
	}
	return n
}

// parseIndex lee el indice conservando el orden de las claves. Clave
// duplicada: gana el ultimo valor en la posicion del primero (como JSON.parse).
func parseIndex(data []byte) ([]IndexEntry, []string, error) {
	var warnings []string
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, []string{"El indice estaba vacio; se tratara como {}."}, nil
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	tok, err := dec.Token()
	if err != nil {
		return nil, nil, fmt.Errorf("JSON invalido: %w", err)
	}
	if d, ok := tok.(json.Delim); !ok || d != '{' {
		return nil, nil, errors.New("JSON invalido: el indice debe ser un objeto { \"alias\": \"./ruta\" }")
	}
	var entries []IndexEntry
	pos := map[string]int{}
	for dec.More() {
		tok, err := dec.Token()
		if err != nil {
			return nil, nil, fmt.Errorf("JSON invalido: %w", err)
		}
		key, _ := tok.(string)
		var raw json.RawMessage
		if err := dec.Decode(&raw); err != nil {
			return nil, nil, fmt.Errorf("JSON invalido en %q: %w", key, err)
		}
		entry := IndexEntry{Key: key}
		var s string
		if json.Unmarshal(raw, &s) == nil {
			entry.Path = s
		} else {
			entry.Raw = raw
		}
		if i, dup := pos[key]; dup {
			warnings = append(warnings, fmt.Sprintf("La clave %q estaba repetida; se conserva el ultimo valor.", key))
			entries[i] = entry
			continue
		}
		pos[key] = len(entries)
		entries = append(entries, entry)
	}
	if _, err := dec.Token(); err != nil {
		return nil, nil, fmt.Errorf("JSON invalido: %w", err)
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, nil, errors.New("JSON invalido: contenido extra despues del objeto")
	}
	return entries, warnings, nil
}

// mergeIndex compara el indice con los archivos escaneados (rutas relativas
// con "/"). exists dice si una ruta de entrada (tal como esta en el JSON)
// apunta a un archivo real aunque no se haya escaneado (fuera del directorio,
// extension no reconocida). No toca el disco: es el nucleo testeable.
func mergeIndex(existing []IndexEntry, scanned []string, exists func(string) bool, foldCase bool) ([]SyncEntry, []string) {
	var warnings []string
	scannedByNorm := make(map[string]string, len(scanned))
	for _, rel := range scanned {
		scannedByNorm[normRel(rel, foldCase)] = rel
	}
	referenced := map[string]bool{}
	keyTaken := map[string]bool{}
	result := make([]SyncEntry, 0, len(existing)+len(scanned))

	for _, e := range existing {
		keyTaken[e.Key] = true
		if e.Raw != nil {
			result = append(result, SyncEntry{IndexEntry: e, Status: StatusInvalid,
				Note: "El valor no es una ruta (string); se conserva sin cambios."})
			continue
		}
		n := normRel(e.Path, foldCase)
		if rel, ok := scannedByNorm[n]; ok {
			referenced[n] = true
			want := "./" + rel
			if e.Path == want {
				result = append(result, SyncEntry{IndexEntry: e, Status: StatusKept})
			} else {
				result = append(result, SyncEntry{
					IndexEntry: IndexEntry{Key: e.Key, Path: want},
					Status:     StatusPathFixed, PrevPath: e.Path,
				})
			}
			continue
		}
		if e.Path != "" && exists(e.Path) {
			result = append(result, SyncEntry{IndexEntry: e, Status: StatusKept,
				Note: "El archivo existe pero no esta entre los escaneados (fuera del directorio o extension no reconocida)."})
			warnings = append(warnings, fmt.Sprintf("%q -> %s existe pero no se escanea; se conserva.", e.Key, e.Path))
			continue
		}
		result = append(result, SyncEntry{IndexEntry: e, Status: StatusRemoved, Note: "El archivo ya no existe."})
	}

	var newRels []string
	for _, rel := range scanned {
		if !referenced[normRel(rel, foldCase)] {
			newRels = append(newRels, rel)
		}
	}
	keys := assignKeys(newRels, func(k string) bool { return keyTaken[k] })
	owner := map[string]string{}
	for _, e := range existing {
		owner[e.Key] = e.Path
	}
	for _, rel := range newRels {
		entry := SyncEntry{IndexEntry: IndexEntry{Key: keys[rel], Path: "./" + rel}, Status: StatusAdded}
		if base := keyForRelPath(rel); base != entry.Key {
			entry.WantedKey = base
			if p, ok := owner[base]; ok {
				entry.Note = fmt.Sprintf("El alias %q ya lo usa %s.", base, p)
			} else {
				entry.Note = fmt.Sprintf("Otro archivo nuevo ya genera el alias %q.", base)
			}
		}
		result = append(result, entry)
	}

	suggestRenames(result, newRels, foldCase)
	return result, warnings
}

// suggestRenames rellena Candidates/Suggested de las entradas removed: un
// alias huerfano puede reasignarse a un archivo nuevo con la misma extension
// (un rename o move). Solo se sugiere cuando es inequivoco.
func suggestRenames(entries []SyncEntry, newRels []string, foldCase bool) {
	fold := func(s string) string {
		if foldCase {
			return strings.ToLower(s)
		}
		return s
	}
	//*Huerfanos por carpeta+extension: con varios huerfanos en la misma
	//carpeta, "el unico nuevo de esa carpeta" ya no dice cual se renombro.
	orphansIn := map[string]int{}
	groupOf := func(rel string) string {
		return fold(path.Dir(rel)) + "|" + strings.ToLower(path.Ext(rel))
	}
	for _, e := range entries {
		if e.Status == StatusRemoved {
			orphansIn[groupOf(cleanRel(e.Path))]++
		}
	}
	claimed := map[string]bool{}
	for i := range entries {
		e := &entries[i]
		if e.Status != StatusRemoved {
			continue
		}
		old := cleanRel(e.Path)
		ext := strings.ToLower(path.Ext(old))
		var sameName, sameDir []string
		for _, rel := range newRels {
			if strings.ToLower(path.Ext(rel)) != ext {
				continue
			}
			e.Candidates = append(e.Candidates, "./"+rel)
			if fold(path.Base(rel)) == fold(path.Base(old)) {
				sameName = append(sameName, "./"+rel)
			}
			if fold(path.Dir(rel)) == fold(path.Dir(old)) {
				sameDir = append(sameDir, "./"+rel)
			}
		}
		var pick string
		switch {
		case len(sameName) == 1:
			pick = sameName[0] // movido de carpeta
		case len(sameName) == 0 && len(sameDir) == 1 && orphansIn[groupOf(old)] == 1:
			pick = sameDir[0] // renombrado en la misma carpeta
		}
		if pick != "" && !claimed[pick] {
			e.Suggested = pick
			claimed[pick] = true
		}
	}
}

func isRegularFile(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.Mode().IsRegular()
}

func checkDir(dir string) error {
	st, err := os.Stat(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("el directorio %s no existe", dir)
		}
		return err
	}
	if !st.IsDir() {
		return fmt.Errorf("%s no es un directorio", dir)
	}
	return nil
}

// PlanIndexSync calcula los cambios sin escribir nada.
func PlanIndexSync(dir, typeFile string) (SyncReport, error) {
	name, err := indexFileFor(typeFile)
	if err != nil {
		return SyncReport{}, err
	}
	if err := checkDir(dir); err != nil {
		return SyncReport{}, err
	}
	report := SyncReport{
		TypeFile:  typeFile,
		Dir:       dir,
		IndexPath: strings.TrimSuffix(filepath.ToSlash(dir), "/") + "/" + name,
		Entries:   []SyncEntry{},
		Warnings:  []string{},
	}

	var existing []IndexEntry
	data, err := os.ReadFile(filepath.Join(dir, name))
	switch {
	case err == nil:
		report.IndexExisted = true
		entries, warnings, perr := parseIndex(data)
		if perr != nil {
			return SyncReport{}, fmt.Errorf("%s: %w", report.IndexPath, perr)
		}
		existing = entries
		report.Warnings = append(report.Warnings, warnings...)
	case os.IsNotExist(err):
		report.Warnings = append(report.Warnings, "No existe "+name+"; se creara.")
	default:
		return SyncReport{}, err
	}

	scanned, err := scanRelPaths(dir, typeFile)
	if err != nil {
		return SyncReport{}, err
	}
	report.ScannedCount = len(scanned)

	exists := func(p string) bool {
		if filepath.IsAbs(p) {
			return isRegularFile(p)
		}
		return isRegularFile(filepath.Join(dir, filepath.FromSlash(strings.ReplaceAll(p, "\\", "/"))))
	}
	entries, warnings := mergeIndex(existing, scanned, exists, foldCaseFS)
	report.Entries = entries
	report.Warnings = append(report.Warnings, warnings...)

	removed := 0
	for _, e := range entries {
		if e.Status == StatusRemoved {
			removed++
		}
	}
	if len(scanned) == 0 && removed > 0 {
		report.Warnings = append(report.Warnings, fmt.Sprintf(
			"El directorio no contiene archivos de tipo %s: se eliminaran %d entradas.", typeFile, removed))
	}
	return report, nil
}

func encodeString(s string) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(s)
	return strings.TrimSuffix(buf.String(), "\n")
}

// serializeIndex escribe el indice en orden, una entrada por linea.
func serializeIndex(entries []IndexEntry) ([]byte, error) {
	seen := map[string]bool{}
	var b strings.Builder
	b.WriteString("{")
	for i, e := range entries {
		if strings.TrimSpace(e.Key) == "" {
			return nil, fmt.Errorf("la entrada %d no tiene alias", i+1)
		}
		if seen[e.Key] {
			return nil, fmt.Errorf("el alias %q esta repetido", e.Key)
		}
		seen[e.Key] = true
		var value string
		if e.Raw != nil {
			var compact bytes.Buffer
			if err := json.Compact(&compact, e.Raw); err != nil {
				return nil, fmt.Errorf("valor invalido en %q: %w", e.Key, err)
			}
			value = compact.String()
		} else {
			if strings.TrimSpace(e.Path) == "" {
				return nil, fmt.Errorf("el alias %q no tiene ruta", e.Key)
			}
			value = encodeString(e.Path)
		}
		if i > 0 {
			b.WriteString(",")
		}
		b.WriteString("\n\t" + encodeString(e.Key) + ": " + value)
	}
	if len(entries) > 0 {
		b.WriteString("\n")
	}
	b.WriteString("}\n")
	return []byte(b.String()), nil
}

// ApplyIndexSync escribe el indice final (ya revisado por el usuario) de
// forma atomica. Si el contenido no cambia, no reescribe el archivo.
func ApplyIndexSync(dir, typeFile string, entries []IndexEntry) error {
	name, err := indexFileFor(typeFile)
	if err != nil {
		return err
	}
	if err := checkDir(dir); err != nil {
		return err
	}
	data, err := serializeIndex(entries)
	if err != nil {
		return err
	}
	target := filepath.Join(dir, name)
	if old, err := os.ReadFile(target); err == nil && bytes.Equal(old, data) {
		return nil
	}
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, data, 0644); err != nil {
		return err
	}
	if err := os.Rename(tmp, target); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}
