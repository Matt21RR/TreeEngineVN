package Api

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestCopyFilesToCopiesFilesAndFolders(t *testing.T) {
	root := t.TempDir()
	src := filepath.Join(root, "src")
	dst := filepath.Join(root, "dst")
	writeFile(t, filepath.Join(src, "a.png"), "A")
	writeFile(t, filepath.Join(src, "pack", "b.ogg"), "B")
	writeFile(t, filepath.Join(src, "pack", "sub", "c.glb"), "C")
	if err := os.MkdirAll(dst, 0755); err != nil {
		t.Fatal(err)
	}

	copied, err := CopyFilesTo([]string{filepath.Join(src, "a.png"), filepath.Join(src, "pack")}, filepath.ToSlash(dst))
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(copied, []string{"a.png", "pack"}) {
		t.Fatalf("copied = %v", copied)
	}
	if got := readFile(t, filepath.Join(dst, "a.png")); got != "A" {
		t.Fatalf("a.png = %q", got)
	}
	if got := readFile(t, filepath.Join(dst, "pack", "sub", "c.glb")); got != "C" {
		t.Fatalf("c.glb = %q", got)
	}
}

func TestCopyFilesToOverwrites(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "src", "a.txt"), "new")
	writeFile(t, filepath.Join(root, "dst", "a.txt"), "old content")

	if _, err := CopyFilesTo([]string{filepath.Join(root, "src", "a.txt")}, filepath.Join(root, "dst")); err != nil {
		t.Fatal(err)
	}
	if got := readFile(t, filepath.Join(root, "dst", "a.txt")); got != "new" {
		t.Fatalf("a.txt = %q", got)
	}
}

func TestCopyFilesToSameFileIsNotTruncated(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "dir", "a.txt")
	writeFile(t, file, "keep me")
	writeFile(t, filepath.Join(root, "dir", "folder", "x.txt"), "x")

	copied, err := CopyFilesTo([]string{file, filepath.Join(root, "dir", "folder")}, filepath.Join(root, "dir"))
	if err != nil {
		t.Fatal(err)
	}
	if len(copied) != 2 {
		t.Fatalf("copied = %v", copied)
	}
	if got := readFile(t, file); got != "keep me" {
		t.Fatalf("a.txt = %q", got)
	}
	if got := readFile(t, filepath.Join(root, "dir", "folder", "x.txt")); got != "x" {
		t.Fatalf("x.txt = %q", got)
	}
}

func TestCopyFilesToFolderIntoItselfFails(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "dir", "a.txt"), "A")

	_, err := CopyFilesTo([]string{filepath.Join(root, "dir")}, filepath.Join(root, "dir"))
	if err == nil {
		t.Fatal("expected error copying a folder into itself")
	}
	if _, err := os.Stat(filepath.Join(root, "dir", "dir")); !os.IsNotExist(err) {
		t.Fatalf("folder copied into itself")
	}

	writeFile(t, filepath.Join(root, "dir", "inner", "b.txt"), "B")
	_, err = CopyFilesTo([]string{filepath.Join(root, "dir")}, filepath.Join(root, "dir", "inner"))
	if err == nil {
		t.Fatal("expected error copying a folder into its own subfolder")
	}
}

func TestCopyFilesToPartialFailure(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "src", "ok.txt"), "ok")
	if err := os.MkdirAll(filepath.Join(root, "dst"), 0755); err != nil {
		t.Fatal(err)
	}

	copied, err := CopyFilesTo([]string{filepath.Join(root, "src", "missing.txt"), filepath.Join(root, "src", "ok.txt")}, filepath.Join(root, "dst"))
	if err == nil {
		t.Fatal("expected error for missing file")
	}
	if !reflect.DeepEqual(copied, []string{"ok.txt"}) {
		t.Fatalf("copied = %v", copied)
	}
}

func TestCopyFilesToRejectsBadTargets(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "file.txt"), "x")

	for _, dir := range []string{".", "./", filepath.Join(root, "nope"), filepath.Join(root, "file.txt")} {
		if _, err := CopyFilesTo([]string{filepath.Join(root, "file.txt")}, dir); err == nil {
			t.Fatalf("expected error for target %q", dir)
		}
	}
}
