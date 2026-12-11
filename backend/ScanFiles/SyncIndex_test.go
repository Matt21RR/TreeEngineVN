package ScanFiles

// Todas las pruebas trabajan en t.TempDir(); nunca tocan ./game.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func writeFile(t *testing.T, p, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

func readFile(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// project crea dir con los archivos dados (vacios) y, si index != "", el textures.json.
func project(t *testing.T, index string, files ...string) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "textures")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		writeFile(t, filepath.Join(dir, filepath.FromSlash(f)), "x")
	}
	if index != "" {
		writeFile(t, filepath.Join(dir, "textures.json"), index)
	}
	return dir
}

func plan(t *testing.T, dir string) SyncReport {
	t.Helper()
	r, err := PlanIndexSync(dir, "texture")
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func find(t *testing.T, r SyncReport, key string) SyncEntry {
	t.Helper()
	for _, e := range r.Entries {
		if e.Key == key {
			return e
		}
	}
	t.Fatalf("no hay entrada %q en %+v", key, r.Entries)
	return SyncEntry{}
}

func byStatus(r SyncReport, status string) []string {
	var keys []string
	for _, e := range r.Entries {
		if e.Status == status {
			keys = append(keys, e.Key)
		}
	}
	return keys
}

// finalEntries reproduce lo que hace la UI por defecto: quita los removed
// sin reasignar y aplica las reasignaciones dadas (alias -> ruta nueva).
func finalEntries(r SyncReport, reassign map[string]string) []IndexEntry {
	used := map[string]bool{}
	for _, p := range reassign {
		used[p] = true
	}
	var out []IndexEntry
	for _, e := range r.Entries {
		switch {
		case e.Status == StatusRemoved:
			if p, ok := reassign[e.Key]; ok {
				out = append(out, IndexEntry{Key: e.Key, Path: p})
			}
		case e.Status == StatusAdded && used[e.Path]:
			// el archivo ya quedo asignado al alias viejo
		default:
			out = append(out, e.IndexEntry)
		}
	}
	return out
}

func applyAndRead(t *testing.T, dir string, entries []IndexEntry) map[string]any {
	t.Helper()
	if err := ApplyIndexSync(dir, "texture", entries); err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(readFile(t, filepath.Join(dir, "textures.json"))), &m); err != nil {
		t.Fatalf("el indice escrito no es JSON valido: %v", err)
	}
	return m
}

func TestRenamedFileSuggestsReassign(t *testing.T) {
	dir := project(t, `{"background": "./bg.png", "logo": "./logo.png"}`, "fondo.png", "logo.png")
	r := plan(t, dir)

	bg := find(t, r, "background")
	if bg.Status != StatusRemoved || bg.Suggested != "./fondo.png" {
		t.Fatalf("background = %+v", bg)
	}
	if find(t, r, "fondo").Status != StatusAdded {
		t.Fatal("fondo deberia salir como nuevo antes de reasignar")
	}

	m := applyAndRead(t, dir, finalEntries(r, map[string]string{"background": bg.Suggested}))
	want := map[string]any{"background": "./fondo.png", "logo": "./logo.png"}
	if !reflect.DeepEqual(m, want) {
		t.Fatalf("indice = %v", m)
	}
	if again := plan(t, dir); len(byStatus(again, StatusKept)) != 2 || len(again.Entries) != 2 {
		t.Fatalf("tras reasignar deberia quedar estable: %+v", again.Entries)
	}
}

func TestMovedToSubfolderSuggestsSameName(t *testing.T) {
	dir := project(t, `{"hero": "./hero.png"}`, "chars/hero.png", "chars/other.png")
	bg := find(t, plan(t, dir), "hero")
	if bg.Status != StatusRemoved || bg.Suggested != "./chars/hero.png" {
		t.Fatalf("hero = %+v", bg)
	}
	if !reflect.DeepEqual(bg.Candidates, []string{"./chars/hero.png", "./chars/other.png"}) {
		t.Fatalf("candidates = %v", bg.Candidates)
	}
}

func TestAmbiguousRenameHasNoSuggestion(t *testing.T) {
	dir := project(t, `{"a": "./a.png"}`, "b.png", "c.png", "d.jpg")
	a := find(t, plan(t, dir), "a")
	if a.Suggested != "" || len(a.Candidates) != 2 {
		t.Fatalf("a = %+v (solo .png y sin sugerencia ambigua)", a)
	}
}

func TestSeveralOrphansSameDirNoGuess(t *testing.T) {
	// Caso real: se borro marker.png y se renombro residentialComplex1.png;
	// no se puede saber cual de los dos corresponde a fondo.png.
	dir := project(t, `{"marker": "./marker.png", "background": "./residentialComplex1.png"}`, "fondo.png")
	r := plan(t, dir)
	for _, k := range []string{"marker", "background"} {
		if e := find(t, r, k); e.Suggested != "" || len(e.Candidates) != 1 {
			t.Fatalf("%s = %+v", k, e)
		}
	}
}

func TestSuggestionNotSharedByTwoOrphans(t *testing.T) {
	dir := project(t, `{"x": "./sub/x.png", "y": "./other/x.png"}`, "x.png")
	r := plan(t, dir)
	if find(t, r, "x").Suggested != "./x.png" || find(t, r, "y").Suggested != "" {
		t.Fatalf("entries = %+v", r.Entries)
	}
}

func TestEmptyDirectory(t *testing.T) {
	dir := project(t, `{"a": "./a.png", "b": "./sub/b.png"}`)
	r := plan(t, dir)
	if !reflect.DeepEqual(byStatus(r, StatusRemoved), []string{"a", "b"}) {
		t.Fatalf("entries = %+v", r.Entries)
	}
	if !strings.Contains(strings.Join(r.Warnings, "|"), "se eliminaran 2 entradas") {
		t.Fatalf("falta el aviso de directorio vacio: %v", r.Warnings)
	}
	if m := applyAndRead(t, dir, finalEntries(r, nil)); len(m) != 0 {
		t.Fatalf("indice = %v", m)
	}
}

func TestEmptyDirectoryWithoutIndex(t *testing.T) {
	dir := project(t, "")
	r := plan(t, dir)
	if r.IndexExisted || len(r.Entries) != 0 {
		t.Fatalf("report = %+v", r)
	}
	applyAndRead(t, dir, finalEntries(r, nil))
	if got := readFile(t, filepath.Join(dir, "textures.json")); got != "{}\n" {
		t.Fatalf("indice = %q", got)
	}
}

func TestMissingDirectoryDoesNotWrite(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "nope")
	if _, err := PlanIndexSync(dir, "texture"); err == nil || !strings.Contains(err.Error(), "no existe") {
		t.Fatalf("err = %v", err)
	}
	if err := ApplyIndexSync(dir, "texture", nil); err == nil {
		t.Fatal("apply deberia fallar sin directorio")
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatal("no debe crear el directorio")
	}
}

func TestSubdirectories(t *testing.T) {
	dir := project(t, "", "chars/jhon/idle.jpg", "gui/next/a/b/c.png", "root.png")
	r := plan(t, dir)
	got := map[string]string{}
	for _, e := range r.Entries {
		got[e.Key] = e.Path
	}
	want := map[string]string{
		"chars_jhon_idle": "./chars/jhon/idle.jpg",
		"gui_next_a_b_c":  "./gui/next/a/b/c.png",
		"root":            "./root.png",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
}

func TestDeletedFile(t *testing.T) {
	dir := project(t, `{"a": "./a.png", "b": "./b.png"}`, "a.png")
	r := plan(t, dir)
	b := find(t, r, "b")
	if b.Status != StatusRemoved || len(b.Candidates) != 0 || b.Suggested != "" {
		t.Fatalf("b = %+v", b)
	}
	if m := applyAndRead(t, dir, finalEntries(r, nil)); !reflect.DeepEqual(m, map[string]any{"a": "./a.png"}) {
		t.Fatalf("indice = %v", m)
	}
}

func TestNewFileCollidesWithExistingAlias(t *testing.T) {
	dir := project(t, `{"background": "./residentialComplex1.png"}`, "residentialComplex1.png", "background.png")
	r := plan(t, dir)
	if e := find(t, r, "background"); e.Status != StatusKept || e.Path != "./residentialComplex1.png" {
		t.Fatalf("el alias original cambio: %+v", e)
	}
	n := find(t, r, "background_2")
	if n.Status != StatusAdded || n.Path != "./background.png" || n.WantedKey != "background" ||
		!strings.Contains(n.Note, "residentialComplex1.png") {
		t.Fatalf("nuevo = %+v", n)
	}
}

func TestNewFileCollidesWithOrphanAlias(t *testing.T) {
	// Renombrado bg.png -> background.png: el alias "background" queda
	// huerfano y el nuevo no puede robarle la clave, pero se sugiere.
	dir := project(t, `{"background": "./bg.png"}`, "background.png")
	r := plan(t, dir)
	if e := find(t, r, "background"); e.Suggested != "./background.png" {
		t.Fatalf("background = %+v", e)
	}
	find(t, r, "background_2")
}

func TestCollisionsInsideScan(t *testing.T) {
	dir := project(t, "", "a/b.png", "a_b.png", "logo.png", "logo.jpg", "logo_2.png")
	r := plan(t, dir)
	got := map[string]string{}
	for _, e := range r.Entries {
		got[e.Path] = e.Key
	}
	want := map[string]string{
		"./a/b.png":    "a_b",
		"./a_b.png":    "a_b_2",
		"./logo.jpg":   "logo",
		"./logo.png":   "logo_3",
		"./logo_2.png": "logo_2",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
	// ScanFiles usa la misma regla: ningun archivo se pierde.
	m, err := ScanFiles(dir, "texture")
	if err != nil {
		t.Fatal(err)
	}
	if len(m) != 5 || m["logo_2"] != "./logo_2.png" || m["a_b_2"] != "./a_b.png" {
		t.Fatalf("ScanFiles = %v", m)
	}
}

func TestNewFileAppendedKeepingOrder(t *testing.T) {
	dir := project(t, "{\n  \"z\":\"./z.png\",\n\n  \"a\":\"./a.png\"\n}", "z.png", "a.png", "m.png")
	r := plan(t, dir)
	var keys []string
	for _, e := range r.Entries {
		keys = append(keys, e.Key)
	}
	if !reflect.DeepEqual(keys, []string{"z", "a", "m"}) {
		t.Fatalf("orden = %v", keys)
	}
	applyAndRead(t, dir, finalEntries(r, nil))
	want := "{\n\t\"z\": \"./z.png\",\n\t\"a\": \"./a.png\",\n\t\"m\": \"./m.png\"\n}\n"
	if got := readFile(t, filepath.Join(dir, "textures.json")); got != want {
		t.Fatalf("indice = %q", got)
	}
}

func TestPathSpellingFixed(t *testing.T) {
	dir := project(t, `{"a": "a.png", "b": ".\\sub\\b.png", "c": "./sub/../c.png"}`, "a.png", "sub/b.png", "c.png")
	r := plan(t, dir)
	for key, want := range map[string]string{"a": "./a.png", "b": "./sub/b.png", "c": "./c.png"} {
		e := find(t, r, key)
		if e.Status != StatusPathFixed || e.Path != want || e.PrevPath == "" {
			t.Fatalf("%s = %+v", key, e)
		}
	}
	if len(byStatus(r, StatusAdded)) != 0 {
		t.Fatalf("no deberia haber nuevos: %+v", r.Entries)
	}
}

func TestCaseFolding(t *testing.T) {
	existing := []IndexEntry{{Key: "m", Path: "./Marker.PNG"}}
	never := func(string) bool { return false }

	folded, _ := mergeIndex(existing, []string{"marker.png"}, never, true)
	if len(folded) != 1 || folded[0].Status != StatusPathFixed || folded[0].Path != "./marker.png" {
		t.Fatalf("foldCase = %+v", folded)
	}
	strict, _ := mergeIndex(existing, []string{"marker.png"}, never, false)
	if len(strict) != 2 || strict[0].Status != StatusRemoved || strict[1].Status != StatusAdded {
		t.Fatalf("sin foldCase = %+v", strict)
	}
	if strict[0].Suggested != "./marker.png" {
		t.Fatalf("deberia sugerir el mismo archivo con otras mayusculas: %+v", strict[0])
	}
}

func TestTwoAliasesSameFile(t *testing.T) {
	dir := project(t, `{"bg": "./a.png", "background": "./a.png"}`, "a.png")
	r := plan(t, dir)
	if !reflect.DeepEqual(byStatus(r, StatusKept), []string{"bg", "background"}) || len(r.Entries) != 2 {
		t.Fatalf("entries = %+v", r.Entries)
	}
}

func TestKeptOutsideScan(t *testing.T) {
	dir := project(t, `{"shared": "../shared.png", "doc": "./readme.txt"}`, "readme.txt")
	writeFile(t, filepath.Join(filepath.Dir(dir), "shared.png"), "x")
	r := plan(t, dir)
	if !reflect.DeepEqual(byStatus(r, StatusKept), []string{"shared", "doc"}) || len(r.Warnings) != 2 {
		t.Fatalf("report = %+v", r)
	}
}

func TestInvalidAndDuplicateEntries(t *testing.T) {
	dir := project(t, `{"a": "./old.png", "n": 5, "o": {"x": [1, 2]}, "a": "./a.png"}`, "a.png")
	r := plan(t, dir)
	if find(t, r, "a").Status != StatusKept || len(r.Entries) != 3 {
		t.Fatalf("entries = %+v", r.Entries)
	}
	if !reflect.DeepEqual(byStatus(r, StatusInvalid), []string{"n", "o"}) {
		t.Fatalf("invalid = %v", byStatus(r, StatusInvalid))
	}
	if !strings.Contains(strings.Join(r.Warnings, "|"), "repetida") {
		t.Fatalf("warnings = %v", r.Warnings)
	}
	applyAndRead(t, dir, finalEntries(r, nil))
	want := "{\n\t\"a\": \"./a.png\",\n\t\"n\": 5,\n\t\"o\": {\"x\":[1,2]}\n}\n"
	if got := readFile(t, filepath.Join(dir, "textures.json")); got != want {
		t.Fatalf("indice = %q", got)
	}
}

func TestMalformedIndexIsNotTouched(t *testing.T) {
	for _, bad := range []string{`{"a": "./a.png",}`, `["./a.png"]`, `{"a": "./a.png"} extra`, `{"a"`} {
		dir := project(t, bad, "a.png")
		if _, err := PlanIndexSync(dir, "texture"); err == nil {
			t.Fatalf("esperaba error con %q", bad)
		}
		if got := readFile(t, filepath.Join(dir, "textures.json")); got != bad {
			t.Fatalf("se modifico el indice: %q", got)
		}
	}
}

func TestEmptyIndexFileAndBOM(t *testing.T) {
	r := plan(t, project(t, "  \n", "a.png"))
	if len(r.Warnings) == 0 || find(t, r, "a").Status != StatusAdded {
		t.Fatalf("report = %+v", r)
	}
	r = plan(t, project(t, "\xef\xbb\xbf{\"a\": \"./a.png\"}", "a.png"))
	if find(t, r, "a").Status != StatusKept {
		t.Fatalf("BOM: %+v", r.Entries)
	}
}

func TestFileTypeFiltering(t *testing.T) {
	dir := project(t, "", "UPPER.PNG", "x.json", "m.lod", "m.tex", "s.txt", "song.mp3", "pic.jpeg")
	r := plan(t, dir)
	var paths []string
	for _, e := range r.Entries {
		paths = append(paths, e.Path)
	}
	if !reflect.DeepEqual(paths, []string{"./UPPER.PNG", "./pic.jpeg"}) {
		t.Fatalf("paths = %v", paths)
	}
	if _, err := PlanIndexSync(dir, "script"); err == nil {
		t.Fatal("script no tiene indice")
	}
	if err := ApplyIndexSync(dir, "../evil", nil); err == nil {
		t.Fatal("tipo desconocido deberia fallar")
	}
}

func TestOtherIndexTypes(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "sounds", "theme.ogg"), "x")
	writeFile(t, filepath.Join(root, "models", "duck.glb"), "x")
	for typ, dir := range map[string]string{"sound": "sounds", "model": "models"} {
		d := filepath.Join(root, dir)
		r, err := PlanIndexSync(d, typ)
		if err != nil || len(r.Entries) != 1 || !strings.HasSuffix(r.IndexPath, "/"+dir+".json") {
			t.Fatalf("%s: %+v %v", typ, r, err)
		}
		if err := ApplyIndexSync(d, typ, finalEntries(r, nil)); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(filepath.Join(d, dir+".json")); err != nil {
			t.Fatal(err)
		}
	}
}

func TestApplyValidation(t *testing.T) {
	dir := project(t, `{"keep": "./a.png"}`, "a.png")
	cases := [][]IndexEntry{
		{{Key: "", Path: "./a.png"}},
		{{Key: "  ", Path: "./a.png"}},
		{{Key: "a", Path: "./a.png"}, {Key: "a", Path: "./b.png"}},
		{{Key: "a", Path: ""}},
		{{Key: "a", Raw: json.RawMessage(`{bad`)}},
	}
	for _, c := range cases {
		if err := ApplyIndexSync(dir, "texture", c); err == nil {
			t.Fatalf("esperaba error con %+v", c)
		}
	}
	if got := readFile(t, filepath.Join(dir, "textures.json")); got != `{"keep": "./a.png"}` {
		t.Fatalf("un apply rechazado modifico el indice: %q", got)
	}
}

func TestApplyIsAtomicAndEscapes(t *testing.T) {
	dir := project(t, "", "a.png")
	m := applyAndRead(t, dir, []IndexEntry{{Key: `q"<&>`, Path: "./ñ & <a>.png"}})
	if m[`q"<&>`] != "./ñ & <a>.png" {
		t.Fatalf("indice = %v", m)
	}
	if strings.Contains(readFile(t, filepath.Join(dir, "textures.json")), "\\"+"u003c") {
		t.Fatal("no deberia escapar HTML")
	}
	if _, err := os.Stat(filepath.Join(dir, "textures.json.tmp")); !os.IsNotExist(err) {
		t.Fatal("quedo el .tmp")
	}
}

func TestIdempotent(t *testing.T) {
	dir := project(t, `{"background": "./bg.png", "x": "x.png"}`, "x.png", "chars/a.png", "new.png")
	r := plan(t, dir)
	applyAndRead(t, dir, finalEntries(r, nil))
	first := readFile(t, filepath.Join(dir, "textures.json"))
	info1, _ := os.Stat(filepath.Join(dir, "textures.json"))

	r2 := plan(t, dir)
	if len(byStatus(r2, StatusKept)) != len(r2.Entries) {
		t.Fatalf("la segunda pasada tiene cambios: %+v", r2.Entries)
	}
	applyAndRead(t, dir, finalEntries(r2, nil))
	info2, _ := os.Stat(filepath.Join(dir, "textures.json"))
	if readFile(t, filepath.Join(dir, "textures.json")) != first || !info1.ModTime().Equal(info2.ModTime()) {
		t.Fatal("la segunda pasada reescribio el archivo")
	}
}
