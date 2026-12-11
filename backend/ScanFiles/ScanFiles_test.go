package ScanFiles

import (
	"path/filepath"
	"reflect"
	"testing"
)

func TestTextureScanAcceptsBrowserImageFormats(t *testing.T) {
	dir := t.TempDir()
	files := []string{
		"a.jpg", "b.jpeg", "c.jpe", "d.jfif", "e.pjpeg", "f.pjp", "g.png", "h.apng",
		"i.gif", "j.webp", "k.avif", "l.bmp", "m.ico", "n.cur", "o.SVG",
		"x.tiff", "y.psd", "z.heic", "w.jxl", "v.tga",
	}
	for _, f := range files {
		writeFile(t, filepath.Join(dir, f), "x")
	}
	got, err := scanRelPaths(dir, "texture")
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"a.jpg", "b.jpeg", "c.jpe", "d.jfif", "e.pjpeg", "f.pjp", "g.png", "h.apng",
		"i.gif", "j.webp", "k.avif", "l.bmp", "m.ico", "n.cur", "o.SVG",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v\nwant %v", got, want)
	}
}
