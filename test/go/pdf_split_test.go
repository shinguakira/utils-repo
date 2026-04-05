package integration

import (
	"os"
	"strings"
	"testing"
)

func TestPdfSplit(t *testing.T) {
	t.Run("--per-file", func(t *testing.T) {
		t.Run("splits 9-page PDF into 3 files of 3 pages each", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 9, dir, "test.pdf")
			outDir := t.TempDir()
			res := run(t, "pdf-split", pdfPath, "--per-file", "3", "--output-dir", outDir)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s stderr: %s", res.ExitCode, res.Stdout, res.Stderr)
			}
			entries, _ := os.ReadDir(outDir)
			if len(entries) != 3 {
				t.Errorf("got %d output files, want 3", len(entries))
			}
		})

		t.Run("uneven split: 10-page PDF with per-file=3 → 4 files", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 10, dir, "test.pdf")
			outDir := t.TempDir()
			res := run(t, "pdf-split", pdfPath, "--per-file", "3", "--output-dir", outDir)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			entries, _ := os.ReadDir(outDir)
			if len(entries) != 4 {
				t.Errorf("got %d output files, want 4", len(entries))
			}
		})

		t.Run("per-file=1 creates one file per page", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 5, dir, "test.pdf")
			outDir := t.TempDir()
			res := run(t, "pdf-split", pdfPath, "--per-file", "1", "--output-dir", outDir)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			entries, _ := os.ReadDir(outDir)
			if len(entries) != 5 {
				t.Errorf("got %d output files, want 5", len(entries))
			}
		})
	})

	t.Run("--pages", func(t *testing.T) {
		t.Run("explicit ranges produce correct number of files", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 10, dir, "test.pdf")
			outDir := t.TempDir()
			res := run(t, "pdf-split", pdfPath, "--pages", "1-3,4-7,8-10", "--output-dir", outDir)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			entries, _ := os.ReadDir(outDir)
			if len(entries) != 3 {
				t.Errorf("got %d files, want 3", len(entries))
			}
		})

		t.Run("single-page range", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 5, dir, "test.pdf")
			outDir := t.TempDir()
			res := run(t, "pdf-split", pdfPath, "--pages", "2", "--output-dir", outDir)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			entries, _ := os.ReadDir(outDir)
			if len(entries) != 1 {
				t.Errorf("got %d files, want 1", len(entries))
			}
		})

		t.Run("out-of-range page → non-zero exit", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 3, dir, "test.pdf")
			res := run(t, "pdf-split", pdfPath, "--pages", "1-10")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit for out-of-range")
			}
		})
	})

	t.Run("--prefix", func(t *testing.T) {
		t.Run("output files use given prefix", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 4, dir, "test.pdf")
			outDir := t.TempDir()
			run(t, "pdf-split", pdfPath, "--per-file", "2", "--output-dir", outDir, "--prefix", "chunk")
			entries, _ := os.ReadDir(outDir)
			for _, e := range entries {
				if !strings.HasPrefix(e.Name(), "chunk-") {
					t.Errorf("expected 'chunk-' prefix, got %q", e.Name())
				}
			}
		})
	})

	t.Run("error cases", func(t *testing.T) {
		t.Run("no split mode → non-zero exit", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 3, dir, "test.pdf")
			res := run(t, "pdf-split", pdfPath)
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit when no mode given")
			}
		})

		t.Run("multiple modes → non-zero exit", func(t *testing.T) {
			dir := t.TempDir()
			pdfPath := createTestPDF(t, 3, dir, "test.pdf")
			res := run(t, "pdf-split", pdfPath, "--per-file", "1", "--pages", "1-2")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit when multiple modes given")
			}
		})

		t.Run("missing file → non-zero exit", func(t *testing.T) {
			res := run(t, "pdf-split", "/no/such/file.pdf", "--per-file", "1")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit for missing file")
			}
		})
	})
}
