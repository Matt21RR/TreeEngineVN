package Request

import (
	"os"
	"path/filepath"
	"testing"
)

func TestGetMimeImagesByExtension(t *testing.T) {
	dir := t.TempDir()
	cases := map[string]string{
		"logo.svg":   "image/svg+xml",
		"logo.SVG":   "image/svg+xml",
		"bg.avif":    "image/avif",
		"bg.bmp":     "image/bmp",
		"icon.ico":   "image/x-icon",
		"photo.jfif": "image/jpeg",
	}
	for name, want := range cases {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>`), 0o644); err != nil {
			t.Fatal(err)
		}
		if got := getMime(p); got != want {
			t.Errorf("getMime(%s) = %q, want %q", name, got, want)
		}
	}
}
