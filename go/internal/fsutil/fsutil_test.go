package fsutil_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/shinguakira/js-utils-go/internal/fsutil"
)

// ---------------------------------------------------------------------------
// ParseSize
// ---------------------------------------------------------------------------

func TestParseSize(t *testing.T) {
	tests := []struct {
		input string
		want  int64
	}{
		{"512", 512},
		{"512b", 512},
		{"1kb", 1024},
		{"10mb", 10 * 1024 * 1024},
		{"2gb", 2 * 1024 * 1024 * 1024},
		{"5MB", 5 * 1024 * 1024},
		{" 4kb ", 4096},
	}
	for _, tc := range tests {
		got, err := fsutil.ParseSize(tc.input)
		if err != nil {
			t.Errorf("ParseSize(%q) unexpected error: %v", tc.input, err)
			continue
		}
		if got != tc.want {
			t.Errorf("ParseSize(%q) = %d, want %d", tc.input, got, tc.want)
		}
	}
}

func TestParseSizeDecimal(t *testing.T) {
	// 1.5mb rounded
	got, err := fsutil.ParseSize("1.5mb")
	if err != nil {
		t.Fatal(err)
	}
	want := int64(1.5 * 1024 * 1024)
	if got != want {
		t.Errorf("ParseSize(1.5mb) = %d, want %d", got, want)
	}
}

func TestParseSizeInvalid(t *testing.T) {
	_, err := fsutil.ParseSize("abc")
	if err == nil {
		t.Error("expected error for invalid size")
	}
}

// ---------------------------------------------------------------------------
// HashFile
// ---------------------------------------------------------------------------

func TestHashFile(t *testing.T) {
	dir := t.TempDir()

	t.Run("produces 64-char hex", func(t *testing.T) {
		f := filepath.Join(dir, "test.txt")
		os.WriteFile(f, []byte("hello world"), 0644)
		h, err := fsutil.HashFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if len(h) != 64 {
			t.Errorf("hash length = %d, want 64", len(h))
		}
	})

	t.Run("identical content → identical hash", func(t *testing.T) {
		a := filepath.Join(dir, "a.txt")
		b := filepath.Join(dir, "b.txt")
		os.WriteFile(a, []byte("same"), 0644)
		os.WriteFile(b, []byte("same"), 0644)
		hA, _ := fsutil.HashFile(a)
		hB, _ := fsutil.HashFile(b)
		if hA != hB {
			t.Error("identical content should produce identical hash")
		}
	})

	t.Run("different content → different hash", func(t *testing.T) {
		a := filepath.Join(dir, "c.txt")
		b := filepath.Join(dir, "d.txt")
		os.WriteFile(a, []byte("aaa"), 0644)
		os.WriteFile(b, []byte("bbb"), 0644)
		hA, _ := fsutil.HashFile(a)
		hB, _ := fsutil.HashFile(b)
		if hA == hB {
			t.Error("different content should produce different hash")
		}
	})
}

// ---------------------------------------------------------------------------
// WalkDir
// ---------------------------------------------------------------------------

func TestWalkDir(t *testing.T) {
	dir := t.TempDir()

	t.Run("yields files in flat dir", func(t *testing.T) {
		os.WriteFile(filepath.Join(dir, "a.txt"), nil, 0644)
		os.WriteFile(filepath.Join(dir, "b.txt"), nil, 0644)
		results, err := fsutil.WalkDir(dir, false, true, false)
		if err != nil {
			t.Fatal(err)
		}
		if len(results) != 2 {
			t.Errorf("got %d files, want 2", len(results))
		}
	})

	t.Run("does not recurse by default", func(t *testing.T) {
		sub := filepath.Join(dir, "sub")
		os.MkdirAll(sub, 0755)
		os.WriteFile(filepath.Join(sub, "nested.txt"), nil, 0644)
		results, err := fsutil.WalkDir(dir, false, true, false)
		if err != nil {
			t.Fatal(err)
		}
		// Only top-level files (a.txt, b.txt)
		if len(results) != 2 {
			t.Errorf("got %d files without recursion, want 2", len(results))
		}
	})

	t.Run("recurses when recursive=true", func(t *testing.T) {
		results, err := fsutil.WalkDir(dir, true, true, false)
		if err != nil {
			t.Fatal(err)
		}
		if len(results) != 3 {
			t.Errorf("got %d files with recursion, want 3", len(results))
		}
	})
}

// ---------------------------------------------------------------------------
// EnsureDir
// ---------------------------------------------------------------------------

func TestEnsureDir(t *testing.T) {
	dir := t.TempDir()
	nested := filepath.Join(dir, "a", "b", "c")
	if err := fsutil.EnsureDir(nested); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(nested)
	if err != nil {
		t.Fatal(err)
	}
	if !info.IsDir() {
		t.Error("expected directory to be created")
	}
}
